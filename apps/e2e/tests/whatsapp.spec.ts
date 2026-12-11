import { expect, type Page, test } from "@playwright/test";

/** Phase 5 : WhatsApp en bac à sable. L'assistant prépare, le coach valide, l'élève réserve depuis la liste. */

async function openWhatsApp(page: Page) {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/whatsapp");
  const connect = page.getByTestId("wa-connect-sandbox");
  const hub = page.getByTestId("whatsapp-screen");
  await expect(connect.or(hub)).toBeVisible();
  if (await connect.isVisible()) await connect.click();
  await expect(hub).toBeVisible();
}

test("un élève demande les créneaux, le coach valide le brouillon, l'élève réserve", async ({ page }, info) => {
  await openWhatsApp(page);
  const phone = `+3361111${String(Date.now()).slice(-4)}`;
  const sim = page.getByTestId("wa-simulator");
  await sim.getByRole("textbox").first().fill(phone);
  await sim.getByTestId("wa-sim-text").fill("Salut ! Il te reste quoi demain ?");
  await sim.getByTestId("wa-sim-send").click();
  await expect(sim.getByTestId("wa-msg-draft")).toBeVisible();

  // Learning mode: the coach validates the draft in the conversation.
  await page.getByTestId(`wa-conv-${phone.slice(1)}`).click();
  await expect(page.getByTestId("wa-draft")).toBeVisible();
  await page.getByTestId("wa-approve").click();
  await expect(page.getByTestId("wa-draft")).toHaveCount(0);
  await expect(page.getByTestId("wa-msg-sent").first()).toBeVisible();

  // The student taps a slot: unknown number → name → booked.
  await page.goto("/whatsapp");
  await page.getByTestId("wa-tabs").getByText("Réglages").click();
  await page.getByTestId("wa-reply-mode").getByText("Réponse automatique").click();
  await page.getByTestId("wa-tabs").getByText("Messages").click();
  const sim3 = page.getByTestId("wa-simulator");
  await sim3.getByRole("textbox").first().fill(phone);
  await sim3.getByTestId("wa-sim-text").fill("Il te reste quoi demain ?");
  await sim3.getByTestId("wa-sim-send").click();
  await sim3.getByTestId("wa-slot").first().click();
  await expect(sim3.getByTestId("wa-sim-thread")).toContainText("prénom et ton nom");
  await sim3.getByTestId("wa-sim-text").fill("Julie Moreau");
  await sim3.getByTestId("wa-sim-send").click();
  await expect(sim3.getByTestId("wa-sim-thread")).toContainText("C'est réservé ✅");
  // Back to learning mode for the next run.
  await page.getByTestId("wa-tabs").getByText("Réglages").click();
  await page.getByTestId("wa-reply-mode").getByText("Apprentissage").click();
});

test("le style appris est affiché en clair et un groupe est créé avec son lien", async ({ page }, info) => {
  await openWhatsApp(page);
  await page.getByTestId("wa-tabs").getByText("Mon style").click();
  await expect(page.getByTestId("wa-style")).toContainText("Tu tutoies");
  await expect(page.getByTestId("wa-style")).toContainText("🎾");

  await page.getByTestId("wa-tabs").getByText("Annonces").click();
  await page.getByTestId("wa-group-subject").fill(`Élèves de Max ${info.project.name}`);
  await page.getByTestId("wa-group-create").click();
  await expect(page.getByTestId("wa-group").filter({ hasText: info.project.name })).toContainText("chat.whatsapp.com");
});
