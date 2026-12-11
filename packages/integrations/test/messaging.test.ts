import { describe, expect, it } from "vitest";
import { FakeMessagingProvider, detectStudentIntent, hubSignature, messageBody, parseWebhook } from "../src/index.js";

describe("WhatsApp webhook parsing", () => {
  it("reads text, list replies, voice notes, history and echoes", () => {
    const b = parseWebhook({
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "111" },
                contacts: [{ wa_id: "336", profile: { name: "Léa" } }],
                messages: [
                  { from: "336", id: "a", timestamp: "1", type: "text", text: { body: "salut" } },
                  { from: "336", id: "b", timestamp: "2", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "book:x", title: "jeu 18h" } } },
                  { from: "336", id: "c", timestamp: "3", type: "audio", audio: { id: "m1" } },
                ],
              },
            },
            { field: "history", value: { history: [{ threads: [{ id: "336", messages: [{ from: "336", timestamp: "4", type: "text", text: { body: "dispo ?" } }] }] }] } },
            { field: "smb_message_echoes", value: { metadata: { phone_number_id: "111" }, message_echoes: [{ to: "336", timestamp: "5", type: "text", text: { body: "oui" } }] } },
          ],
        },
      ],
    });
    expect(b.messages.map((m) => m.kind)).toEqual(["text", "reply", "audio"]);
    expect(b.messages[0]).toMatchObject({ name: "Léa", text: "salut", phoneNumberId: "111" });
    expect(b.messages[1]).toMatchObject({ replyId: "book:x" });
    expect(b.history).toEqual([{ threadId: "336", from: "336", timestamp: "4", text: "dispo ?" }]);
    expect(b.echoes[0]).toMatchObject({ to: "336", text: "oui" });
  });

  it("builds Cloud API bodies for lists, groups and templates", () => {
    const list = messageBody("336", { type: "list", text: "Choisis", button: "Voir les créneaux", rows: [{ id: "r1", title: "Jeudi 18h00 très long titre", description: "Lyon" }] }) as any;
    expect(list.interactive.action.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
    expect((messageBody("g1", { type: "text", text: "hey" }, true) as any).recipient_type).toBe("group");
    expect((messageBody("336", { type: "template", name: "rappel_cours", language: "fr", params: ["a"] }) as any).template.components[0].parameters).toEqual([{ type: "text", text: "a" }]);
  });

  it("checks the X-Hub-Signature-256 header", () => {
    const p = new FakeMessagingProvider("secret");
    expect(p.verifySignature("{}", hubSignature("{}", "secret"))).toBe(true);
    expect(p.verifySignature("{}", hubSignature("{}", "other"))).toBe(false);
    expect(p.verifySignature("{}", undefined)).toBe(false);
  });

  it("understands what students usually ask", () => {
    expect(detectStudentIntent("Il te reste quoi jeudi ?")).toBe("openings");
    expect(detectStudentIntent("Je dois annuler demain")).toBe("cancel");
    expect(detectStudentIntent("J'ai cours quand ?")).toBe("mine");
    expect(detectStudentIntent("Je veux une réduction")).toBe("escalate");
  });
});
