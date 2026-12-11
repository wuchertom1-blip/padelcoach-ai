import { describe, expect, it } from "vitest";
import { AGENT_TEMPLATES, AGENT_TOOLS, AUTOMATION_TEMPLATES, automationInputSchema, describeTrigger, evaluateConditions, renderMessage } from "../src/index.js";

describe("automations", () => {
  const ctx = {
    student: { firstName: "Léa", lessonCount: 3, whatsappConsent: true, hasEmail: true },
    lesson: { sessionName: "Collectif niveau 3", centerName: "Padel Club Lyon", hasSharedNote: false, isGroup: true, date: "12 décembre" },
  };

  it("evaluates conditions (all must hold, missing fields fail)", () => {
    expect(evaluateConditions([], ctx)).toBe(true);
    expect(evaluateConditions([{ field: "student.lessonCount", op: "gte", value: 3 }, { field: "lesson.isGroup", op: "eq", value: true }], ctx)).toBe(true);
    expect(evaluateConditions([{ field: "lesson.hasSharedNote", op: "eq", value: true }], ctx)).toBe(false);
    expect(evaluateConditions([{ field: "lesson.centerName", op: "contains", value: "lyon" }], ctx)).toBe(true);
    expect(evaluateConditions([{ field: "lesson.isGroup", op: "eq", value: true }], { student: ctx.student })).toBe(false);
  });

  it("renders placeholders and keeps unknown ones", () => {
    expect(renderMessage("Salut {prenom} ! {lien_avis} {inconnu}", { prenom: "Léa", lien_avis: "https://g.page/r/x" })).toBe("Salut Léa ! https://g.page/r/x {inconnu}");
    expect(renderMessage("Salut {prenom}", {})).toBe("Salut");
  });

  it("ships valid templates for the spec's automations", () => {
    expect(AUTOMATION_TEMPLATES.map((t) => t.templateKey)).toEqual(["post_lesson_report", "inactive_30", "review_after_3", "weekly_recap"]);
    for (const t of AUTOMATION_TEMPLATES) expect(automationInputSchema.safeParse(t).success).toBe(true);
    expect(describeTrigger({ type: "weekly", weekday: 7, time: "19:00" })).toBe("Chaque dimanche à 19h");
    expect(describeTrigger({ type: "nth_lesson", n: 3, delayHours: 3 })).toBe("Après le 3e cours d'un élève");
  });

  it("agent templates only use tools allowed on their channels", () => {
    for (const a of AGENT_TEMPLATES) {
      const allowed: readonly string[] = a.channels.includes("app") ? AGENT_TOOLS.app : AGENT_TOOLS.student;
      for (const tool of a.tools) expect(allowed).toContain(tool);
    }
  });
});
