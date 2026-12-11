import { describe, expect, it } from "vitest";
import { FakeLlmProvider, detectIntent } from "../src/fake-llm.js";
import { type LlmRequest, llmCostMicros } from "../src/llm.js";

const context = "Aujourd'hui : 2026-12-11 (vendredi), il est 14:00, fuseau Europe/Paris.";
const agentTools = (names: string[]) => names.map((name) => ({ name, description: "", inputSchema: { type: "object" } }));

async function firstCall(text: string, tools: string[]) {
  const llm = new FakeLlmProvider();
  const req: LlmRequest = { tier: "agent", system: "", context, tools: agentTools(tools), messages: [{ role: "user", content: [{ type: "text", text }] }] };
  const res = await llm.complete(req);
  return res.content[0]!;
}

describe("fake model (demo and tests)", () => {
  it("routes the V1 example requests", () => {
    expect(detectIntent("Ajoute des dispos mardi et jeudi 18h-21h à Club A pour tout le mois de janvier")).toBe("availability");
    expect(detectIntent("Déplace le cours de Léa de demain à vendredi même heure et préviens-la")).toBe("move");
    expect(detectIntent("Combien de cours a pris Thomas depuis septembre et qu'est-ce qu'on a travaillé ?")).toBe("history");
    expect(detectIntent("Cours avec Hugo terminé : on a fait bandeja et sortie de vitre, il doit travailler son placement au filet")).toBe("note");
    expect(detectIntent("Prépare-moi un plan de 6 séances pour Marie, objectif passer niveau 3")).toBe("plan");
    expect(detectIntent("Qui me doit de l'argent ? Envoie-leur un lien de paiement")).toBe("unpaid");
    expect(detectIntent("Il fait beau")).toBeNull();
  });

  it("turns the requests into tool calls with dates resolved from today", async () => {
    expect(await firstCall("Ajoute des dispos mardi et jeudi 18h-21h à Club A pour tout le mois de janvier", ["create_availability"])).toMatchObject({
      type: "tool_use",
      name: "create_availability",
      input: { center: "Club A", weekdays: [2, 4], startTime: "18:00", endTime: "21:00", from: "2027-01-01", to: "2027-01-31" },
    });
    expect(await firstCall("Déplace le cours de Léa de demain à vendredi même heure et préviens-la", ["move_lesson"])).toMatchObject({
      input: { student: "Léa", date: "2026-12-12", newDate: "2026-12-18", newTime: null, notify: true },
    });
    expect(await firstCall("Combien de cours a pris Thomas depuis septembre ?", ["get_student_history"])).toMatchObject({
      input: { student: "Thomas", since: "2026-09-01" },
    });
    expect(await firstCall("Prépare-moi un plan de 6 séances pour Marie, objectif passer niveau 3", ["create_training_plan"])).toMatchObject({
      input: { student: "Marie", goal: "passer niveau 3" },
    });
  });

  it("streams its text in sentences", async () => {
    const llm = new FakeLlmProvider();
    const pieces: string[] = [];
    await llm.complete({ tier: "router", system: "", context, tools: agentTools(["route_to_agent"]), messages: [{ role: "user", content: [{ type: "text", text: "Salut" }] }], onText: (t) => pieces.push(t) });
    expect(pieces.length).toBeGreaterThan(1);
  });
});

describe("LLM cost", () => {
  it("prices tokens per model, cache reads at 10 %", () => {
    const u = { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 };
    expect(llmCostMicros("claude-opus-5-5", u)).toBe(4_000_000 + 2_000_000 + 400_000);
    expect(llmCostMicros("claude-haiku-5-5", u)).toBe(100_000 + 50_000 + 10_000);
  });
});
