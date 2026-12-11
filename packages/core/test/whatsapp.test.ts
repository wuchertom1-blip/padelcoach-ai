import { describe, expect, it } from "vitest";
import {
  analyzeStyle,
  buildPairs,
  chatAuthors,
  describeStyle,
  faqTopic,
  formatSlotsAnnouncement,
  nearestExamples,
  parseChatExport,
} from "../src/whatsapp.js";

const ANDROID = `12/03/2026 18:42 - Léa: Salut ! Il te reste quoi jeudi ?
12/03/2026 18:50 - Max Coach: Salut Léa 🎾 j'ai 18h et 19h30 à Lyon, ça te va ?
12/03/2026 18:51 - Léa: 18h parfait
12/03/2026 18:52 - Max Coach: Top, c'est noté 💪
à jeudi !
13/03/2026 09:10 - Léa: C'est combien le cours ?
13/03/2026 09:30 - Max Coach: 45€ le cours individuel, 25€ en collectif 🎾
13/03/2026 09:31 - Léa: <Médias omis>`;

const IOS = `[14/03/2026 10:00:05] Hugo: Bonjour, je vais être en retard de 10 min
[14/03/2026 10:01:00] Max Coach: Pas de souci, t'inquiète 👍`;

describe("WhatsApp chat export", () => {
  it("parses Android and iOS formats, multi-line messages, skips media", () => {
    const a = parseChatExport(ANDROID);
    expect(a).toHaveLength(6);
    expect(a[0]).toMatchObject({ author: "Léa", text: "Salut ! Il te reste quoi jeudi ?" });
    expect(a[0]!.at).toBe("2026-03-12T17:42:00.000Z");
    expect(a[3]!.text).toBe("Top, c'est noté 💪\nà jeudi !");
    const i = parseChatExport(IOS);
    expect(i).toHaveLength(2);
    expect(i[1]!.author).toBe("Max Coach");
    expect(chatAuthors(a)).toEqual([{ name: "Léa", count: 3 }, { name: "Max Coach", count: 3 }]);
  });

  it("builds question → answer pairs and a style profile", () => {
    const lines = [...parseChatExport(ANDROID), ...parseChatExport(IOS)];
    const isCoach = (a: string) => a === "Max Coach";
    const pairs = buildPairs(lines, isCoach);
    expect(pairs).toHaveLength(4);
    expect(pairs[2]).toEqual({ question: "C'est combien le cours ?", answer: "45€ le cours individuel, 25€ en collectif 🎾" });
    const p = analyzeStyle(lines.filter((l) => isCoach(l.author)), pairs);
    expect(p.address).toBe("tu");
    expect(p.emojis).toContain("🎾");
    expect(p.emojiRate).toBe(1);
    expect(p.faq.price).toContain("45€");
    expect(p.faq.late).toContain("Pas de souci");
    expect(p.greetings).toEqual(["Salut"]);
    const text = describeStyle(p).join(" ");
    expect(text).toContain("Tu tutoies");
    expect(text).toContain("🎾");
    expect(text).toContain("tarifs");
  });

  it("detects FAQ topics and finds similar examples", () => {
    expect(faqTopic("Il y a un parking ?")).toBe("parking");
    expect(faqTopic("on annule si il pleut ?")).toBe("cancel");
    const ex = [
      { question: "c'est combien un cours ?", answer: "45€" },
      { question: "il te reste de la place jeudi ?", answer: "oui 18h" },
    ];
    expect(nearestExamples("Combien coûte un cours individuel ?", ex)[0]!.answer).toBe("45€");
  });

  it("formats the weekly announcement grouped by day and center", () => {
    const text = formatSlotsAnnouncement(
      [
        { startsAt: "2026-12-15T17:00:00.000Z", centerName: "Padel Club Lyon" },
        { startsAt: "2026-12-15T18:30:00.000Z", centerName: "Padel Club Lyon" },
        { startsAt: "2026-12-16T09:00:00.000Z", centerName: "Urban Padel" },
      ],
      { zone: "Europe/Paris", bookingUrl: "https://app/c/max" },
    )!;
    expect(text).toContain("*Mardi 15 décembre*\n📍 Padel Club Lyon : 18h, 19h30");
    expect(text).toContain("📍 Urban Padel : 10h");
    expect(text).toContain("👉 Réserve ici : https://app/c/max");
    expect(formatSlotsAnnouncement([], { zone: "Europe/Paris", bookingUrl: "x" })).toBeNull();
  });
});
