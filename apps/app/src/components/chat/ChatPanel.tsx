import Ionicons from "@expo/vector-icons/Ionicons";
import type { AiActionCard, AiAgent, AiCard, AiMessageDto } from "@padelcoach/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetch as expoFetch } from "expo/fetch";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, Pressable, ScrollView, type ScrollViewInstance, Text, TextInput, View } from "react-native";
import { useApi } from "../../lib/auth";
import { font, radius, space, touch, useColors, withAlpha } from "../../lib/theme";
import { useDictation, useSpeaker } from "../../lib/voice";
import { Chip, ErrorView } from "../ui";
import { ActionCardView, InfoCard } from "./cards";

type Pending = { agent: AiAgent | null; text: string; cards: AiCard[] };

/** Streaming on iOS/Android needs expo/fetch; the browser's fetch already streams. */
const streamFetch = Platform.OS === "web" ? undefined : (expoFetch as unknown as typeof fetch);

export function ChatPanel({ compact = false, onClose }: { compact?: boolean; onClose?: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const api = useApi();
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessageDto[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [speakAloud, setSpeakAloud] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const abort = useRef<AbortController | null>(null);
  const speaker = useSpeaker();
  const pressStart = useRef(0);

  const history = useQuery({ queryKey: ["ai-conversations"], queryFn: api.aiConversations, enabled: showHistory });
  const agents = useQuery({ queryKey: ["custom-agents"], queryFn: api.customAgents });
  const appAgents = (agents.data ?? []).filter((a) => a.enabled && a.channels.includes("app"));
  const [customAgentId, setCustomAgentId] = useState<string | null>(null);

  const dictation = useDictation((text) => send(text, true));
  const shown = dictation.listening ? dictation.transcript : input;

  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: true });
  }, [messages, pending]);

  async function send(raw: string, viaVoice = false) {
    const text = raw.trim();
    if (!text || pending) return;
    setError(null);
    setInput("");
    speaker.stop();
    const voiceOut = speakAloud || viaVoice;
    const now = new Date().toISOString();
    setMessages((m) => [...m, { id: `local-${now}`, role: "user", agent: null, text, cards: [], viaVoice, createdAt: now }]);
    setPending({ agent: null, text: "", cards: [] });
    abort.current = new AbortController();
    try {
      const res = await api.aiChat(
        { conversationId, customAgentId: conversationId ? null : customAgentId, text, viaVoice },
        {
          onAgent: (agent) => setPending((p) => (p ? { ...p, agent } : p)),
          onDelta: (d) => {
            setPending((p) => (p ? { ...p, text: p.text + d } : p));
            if (voiceOut) {
              speaker.feed(d);
              setSpeaking(true);
            }
          },
          onCard: (card) => setPending((p) => (p ? { ...p, cards: [...p.cards, card] } : p)),
        },
        abort.current.signal,
        streamFetch,
      );
      setConversationId(res.conversationId);
      setMessages((m) => [...m, res.message]);
      if (res.message.cards.some((x) => x.type === "action" && x.status === "executed")) qc.invalidateQueries();
      if (voiceOut) {
        speaker.onIdle(() => {
          setSpeaking(false);
          // Hands-free: listen again once the answer has been said.
          if (handsFree && dictation.supported) dictation.start();
        });
        speaker.flush();
      }
    } catch (e) {
      setError(e);
      speaker.stop();
      setSpeaking(false);
    } finally {
      setPending(null);
      abort.current = null;
    }
  }

  function replaceCard(card: AiActionCard) {
    setMessages((ms) =>
      ms.map((m) => ({ ...m, cards: m.cards.map((x) => (x.type === "action" && x.actionId === card.actionId ? card : x)) })),
    );
  }

  async function act(card: AiActionCard, kind: "confirm" | "cancel" | "undo" | "edit") {
    setBusyAction(card.actionId);
    setError(null);
    try {
      if (kind === "confirm") replaceCard(await api.confirmAiAction(card.actionId));
      if (kind === "undo") replaceCard(await api.undoAiAction(card.actionId));
      if (kind === "cancel" || kind === "edit") replaceCard(await api.cancelAiAction(card.actionId));
      if (kind === "edit") setInput(`${t("chat.action.editPrefix")}${card.summary}`);
      if (kind !== "cancel" && kind !== "edit") qc.invalidateQueries();
    } catch (e) {
      setError(e);
    } finally {
      setBusyAction(null);
    }
  }

  async function open(id: string) {
    setShowHistory(false);
    const conv = await api.aiConversation(id);
    setConversationId(conv.id);
    setMessages(conv.messages);
  }

  function reset() {
    abort.current?.abort();
    speaker.stop();
    setConversationId(null);
    setMessages([]);
    setShowHistory(false);
    setError(null);
  }

  const micDown = () => {
    pressStart.current = Date.now();
    if (!dictation.listening) dictation.start();
  };
  // Hold to talk: releasing stops. A quick tap keeps listening until the silence at the end of the sentence.
  const micUp = () => {
    if (Date.now() - pressStart.current > 400) dictation.stop();
  };

  const renderCards = (cards: AiCard[]) =>
    cards.map((card, i) =>
      card.type === "action" ? (
        <ActionCardView
          key={card.actionId}
          card={card}
          busy={busyAction === card.actionId}
          onValidate={() => act(card, "confirm")}
          onEdit={() => act(card, "edit")}
          onCancel={() => act(card, "cancel")}
          onUndo={() => act(card, "undo")}
        />
      ) : (
        <InfoCard key={`${card.type}-${i}`} card={card} />
      ),
    );

  const bubble = (m: { role: string; text: string; agent?: AiAgent | null }, key: string, testID?: string) => {
    const mine = m.role === "user";
    if (!m.text) return null;
    return (
      <View key={key} style={{ alignItems: mine ? "flex-end" : "flex-start", gap: 2 }}>
        {!mine && m.agent ? <Text style={{ color: c.textMuted, fontSize: 12 }}>{t(`chat.agents.${m.agent}`)}</Text> : null}
        <View
          testID={testID}
          style={{
            maxWidth: "88%",
            backgroundColor: mine ? c.primary : c.surfaceAlt,
            borderRadius: radius.lg,
            paddingVertical: space.sm,
            paddingHorizontal: space.md,
          }}
        >
          <Text selectable style={{ color: mine ? c.primaryText : c.text, fontSize: font.md, lineHeight: 21 }}>
            {m.text}
          </Text>
        </View>
      </View>
    );
  };

  const examples = t("chat.examples", { returnObjects: true }) as string[];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="chat-panel">
      <View style={{ flexDirection: "row", gap: space.sm, padding: space.sm, borderBottomWidth: 1, borderColor: c.border, alignItems: "center" }}>
        {compact ? <Text style={{ color: c.text, fontWeight: "700", flex: 1, paddingLeft: space.sm }}>{t("chat.panel")}</Text> : <View style={{ flex: 1 }} />}
        {compact ? (
          <>
            <IconButton testID="chat-history" icon="time-outline" label={t("chat.history")} active={showHistory} onPress={() => setShowHistory((v) => !v)} />
            <IconButton testID="chat-new" icon="create-outline" label={t("chat.new")} onPress={reset} />
          </>
        ) : (
          <>
            <Chip testID="chat-history" label={t("chat.history")} selected={showHistory} onPress={() => setShowHistory((v) => !v)} />
            <Chip testID="chat-new" label={t("chat.new")} onPress={reset} />
          </>
        )}
        {onClose ? (
          <Pressable testID="chat-panel-close" accessibilityRole="button" accessibilityLabel={t("common.close", { defaultValue: "Fermer" })} onPress={onClose} style={{ padding: space.sm }}>
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView ref={scroll} contentContainerStyle={{ padding: space.md, gap: space.md }} keyboardShouldPersistTaps="handled">
        {showHistory ? (
          <View style={{ gap: space.sm }}>
            {history.isLoading ? <ActivityIndicator color={c.primary} /> : null}
            {history.data?.length === 0 ? <Text style={{ color: c.textMuted }}>{t("chat.historyEmpty")}</Text> : null}
            {history.data?.map((h) => (
              <Pressable key={h.id} onPress={() => open(h.id)} style={{ padding: space.md, backgroundColor: c.surface, borderRadius: radius.md }}>
                <Text style={{ color: c.text }} numberOfLines={1}>
                  {h.title}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {messages.length === 0 && !pending && !showHistory ? (
          <View style={{ gap: space.sm }}>
            {appAgents.length ? (
              <View testID="chat-agent-picker" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                <Chip label={t("chat.agents.orchestrator")} selected={!customAgentId} onPress={() => setCustomAgentId(null)} />
                {appAgents.map((a) => (
                  <Chip key={a.id} testID="chat-agent" label={a.name} selected={customAgentId === a.id} onPress={() => setCustomAgentId(a.id)} />
                ))}
              </View>
            ) : null}
            <Text style={{ color: c.textMuted, fontSize: font.md }}>
              {customAgentId ? t("chat.customIntro", { name: appAgents.find((a) => a.id === customAgentId)?.name ?? "" }) : t("chat.intro")}
            </Text>
            {examples.map((e) => (
              <Pressable
                key={e}
                testID="chat-example"
                onPress={() => send(e)}
                style={{ padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface }}
              >
                <Text style={{ color: c.text, fontSize: font.sm }}>« {e} »</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {messages.map((m) => (
          <View key={m.id} style={{ gap: space.sm }} testID={m.role === "assistant" ? "chat-answer" : undefined}>
            {bubble(m, `b-${m.id}`, m.role === "assistant" ? "chat-answer-text" : "chat-question")}
            {renderCards(m.cards)}
          </View>
        ))}
        {pending ? (
          <View style={{ gap: space.sm }}>
            {pending.text ? bubble({ role: "assistant", text: pending.text, agent: pending.agent }, "pending") : null}
            {renderCards(pending.cards)}
            <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
              <ActivityIndicator color={c.primary} />
              <Text style={{ color: c.textMuted }}>{pending.agent ? t(`chat.agents.${pending.agent}`) : t("chat.thinking")}</Text>
            </View>
          </View>
        ) : null}
        {error ? <ErrorView error={error} /> : null}
        {dictation.error ? (
          <Text style={{ color: c.danger }}>{dictation.error === "denied" ? t("chat.voice.denied") : dictation.error}</Text>
        ) : null}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderColor: c.border, padding: space.sm, gap: space.sm, backgroundColor: c.surface }}>
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          <Chip testID="chat-speak-toggle" label={`🔊 ${t("chat.voice.speak")}`} selected={speakAloud} onPress={() => setSpeakAloud((v) => !v)} />
          {dictation.supported ? (
            <Chip testID="chat-handsfree" label={`🎧 ${t("chat.voice.handsFree")}`} selected={handsFree} onPress={() => {
              setHandsFree((v) => !v);
              setSpeakAloud(true);
            }} />
          ) : null}
          {speaking ? (
            <Chip
              testID="chat-stop-voice"
              label={`⏹ ${t("chat.voice.stop")}`}
              onPress={() => {
                speaker.stop();
                setSpeaking(false);
                abort.current?.abort();
              }}
            />
          ) : null}
        </View>
        <View style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-end" }}>
          <TextInput
            testID="chat-input"
            value={shown}
            onChangeText={setInput}
            editable={!dictation.listening}
            placeholder={dictation.listening ? t("chat.voice.listening") : t("chat.placeholder")}
            placeholderTextColor={c.textMuted}
            multiline
            onKeyPress={(e) => {
              const ev = e.nativeEvent as unknown as { key: string; shiftKey?: boolean };
              if (Platform.OS === "web" && ev.key === "Enter" && !ev.shiftKey) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                send(input);
              }
            }}
            style={{
              flex: 1,
              minHeight: touch,
              maxHeight: 140,
              color: c.text,
              backgroundColor: c.bg,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: dictation.listening ? c.primary : c.border,
              paddingHorizontal: space.md,
              paddingVertical: space.sm,
              fontSize: font.md,
            }}
          />
          {dictation.supported ? (
            <Pressable
              testID="chat-mic"
              accessibilityRole="button"
              accessibilityLabel={t("chat.voice.mic")}
              onPressIn={micDown}
              onPressOut={micUp}
              style={{
                width: touch,
                height: touch,
                borderRadius: radius.pill,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: dictation.listening ? c.danger : withAlpha(c.primary, 0.15),
              }}
            >
              <Ionicons name={dictation.listening ? "radio-button-on" : "mic"} size={22} color={dictation.listening ? "#fff" : c.primary} />
            </Pressable>
          ) : null}
          <Pressable
            testID="chat-send"
            accessibilityRole="button"
            accessibilityLabel={t("chat.send")}
            disabled={!input.trim() || Boolean(pending)}
            onPress={() => send(input)}
            style={{
              width: touch,
              height: touch,
              borderRadius: radius.pill,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c.primary,
              opacity: !input.trim() || pending ? 0.5 : 1,
            }}
          >
            <Ionicons name="arrow-up" size={22} color={c.primaryText} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function IconButton({ icon, label, onPress, active, testID }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; active?: boolean; testID?: string }) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: active ? withAlpha(c.primary, 0.2) : "transparent" }}
    >
      <Ionicons name={icon} size={20} color={active ? c.primary : c.textMuted} />
    </Pressable>
  );
}
